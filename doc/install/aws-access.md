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

With no account list, or a list with no ids in it, the collector uses the
first of these that applies:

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

The collector runs with the IAM role of its service account. There are two
methods. Pick the one that matches the trust policies you create.

| Method | When to use it | `aws.roleName` | Accounts collected |
|---|---|---|---|
| Assume role | Several accounts, or one role per account that trusts a central role | The read-only role's name, `NetworkMapReadOnly` by default | Every listed account |
| Web identity | One account, whose read-only role trusts the cluster directly | Empty | Only the account of the service account's role |

**Assume role.** The service account has a **collector role**. It assumes a
**read-only role** with the same name in every listed account, including the
collector's own account. No credentials are stored anywhere, because the
assumed sessions refresh themselves.

```text
collector pod on EKS
  └─ collector role ── sts:AssumeRole ──> NetworkMapReadOnly in account 111111111111
                                     ──> NetworkMapReadOnly in account 222222222222
                                     ──> ...
```

**Web identity.** The service account has the read-only role itself. That
role trusts the cluster's OIDC provider, as other services on the cluster
often do. The collector uses the role as it is and assumes nothing. List
that role's account in `accounts`. Another listed account shows as denied.

```text
collector pod on EKS
  └─ sts:AssumeRoleWithWebIdentity ──> read-only role in account 111111111111
```

The read-only role's name is a setting. It is `aws.roleName` in Helm and
`AWS_ROLE_NAME` elsewhere, with `NetworkMapReadOnly` as the default. When the
collector role already has the read-only role's name in an account, the
collector reads that account with it and assumes nothing there.

### IAM policies

Ready-to-use policies are in [`deploy/iam/`](../../deploy/iam/):

| Method | Role | Create it in | Permissions policy | Trust policy |
|---|---|---|---|---|
| Assume role | Collector role | The account that runs the collector | [`collector-role-permissions.json`](../../deploy/iam/collector-role-permissions.json) | [`collector-role-trust-eks-irsa.json`](../../deploy/iam/collector-role-trust-eks-irsa.json) for EKS with IRSA<br>[`collector-role-trust-eks-pod-identity.json`](../../deploy/iam/collector-role-trust-eks-pod-identity.json) for EKS Pod Identity |
| Assume role | `NetworkMapReadOnly` | Every listed account | [`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json) | [`read-only-role-trust.json`](../../deploy/iam/read-only-role-trust.json) |
| Web identity | Read-only role, any name | The account to collect | [`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json) | [`collector-role-trust-eks-irsa.json`](../../deploy/iam/collector-role-trust-eks-irsa.json) |

### Set up the roles for assume role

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
     API Gateway, CloudFront, WAF, Shield, Direct Connect, and
     `iam:ListAccountAliases`. The Direct Connect actions are
     [optional](#direct-connect).
   - Use `read-only-role-trust.json` as the trust policy, with the collector
     role's ARN.

With AWS Organizations, a CloudFormation StackSet creates the read-only role
in every account at once.

### Set up the role for web identity

1. **Register the cluster's OIDC provider** in the account to collect, if it
   is not there yet. A trust policy can only name a provider in its own
   account.
2. **Create the read-only role** in that account.
   - Attach `read-only-role-permissions.json`.
   - Use `collector-role-trust-eks-irsa.json` as the trust policy. Replace
     the OIDC provider id, the region, the account, and the service account,
     as for the collector role above.
3. **Set the Helm values.** Set the role ARN as the service account
   annotation, keep `aws.roleName` empty, and list that role's account in
   `accounts`:

   ```yaml
   aws:
     roleName: ""
   accounts:
     - "111111111111"
   serviceAccount:
     annotations:
       eks.amazonaws.com/role-arn: arn:aws:iam::111111111111:role/kladograph-read-only
   ```

## Network ACLs and Security Groups

By default the collector does not read Network ACLs or Security Groups, and the
policies above do not allow it to. To see them and their rules on the map, do
both of these steps:

1. **Add the permissions.** Attach
   [`read-only-role-security-rules.json`](../../deploy/iam/read-only-role-security-rules.json)
   to the read-only role in every listed account, beside its first policy. In
   local mode, your own profiles need the same actions. A profile with a
   read-only policy from AWS, such as `ReadOnlyAccess`, usually has them.
2. **Turn it on.** Set `collector.securityRules: true` in Helm, or
   `COLLECT_SECURITY_RULES=true` in Docker Compose, and apply the change. The
   next collection reads them.

The policy allows these six actions, all of them read only:

| Action | Used for |
|---|---|
| `ec2:DescribeNetworkAcls` | The Network ACLs, their rules, and their Subnets |
| `ec2:DescribeSecurityGroups` | The Security Groups and their rules |
| `ec2:DescribeSecurityGroupVpcAssociations` | Groups that belong to more than one VPC |
| `ec2:DescribeNetworkInterfaces` | Which resources and Subnets use a group. No address of an interface is stored |
| `ec2:DescribeManagedPrefixLists` | The names of the prefix lists that a rule uses |
| `ec2:GetManagedPrefixListEntries` | The ranges in those prefix lists |

When an action is missing, the rest is still collected, and the map shows
[Missing permission](../operator-manual/troubleshooting.md#warnings) with the
name of that action.

To stop, set the value back to `false`. The next collection of each account
removes the Network ACLs and Security Groups from the database. Then you can
detach the policy.

[Network ACLs and Security Groups](../user-guide/security-rules.md) shows what you
see on the map.

## Direct Connect

Direct Connect is collected by default, and its permissions are optional. The
read-only policy above already holds them. If you created the role from an
older policy, update it with
[`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json)
in every listed account. In local mode, your own profiles need the same
actions. A profile with a read-only policy from AWS, such as `ReadOnlyAccess`,
usually has them.

These are the five actions, all of them read only:

| Action | Used for | Without only this action |
|---|---|---|
| `directconnect:DescribeConnections` | The circuits | Circuits outside a LAG are missing. One that a virtual interface names shows as a dashed DX with its id |
| `directconnect:DescribeLags` | The LAGs and their circuits | The circuits of a LAG still show, but not as a LAG. A LAG that a virtual interface names shows as a second, dashed DX with its id |
| `directconnect:DescribeVirtualInterfaces` | What runs on each circuit, and the gateway it goes to | Circuits and Direct Connect Gateways show with no line between them |
| `directconnect:DescribeDirectConnectGateways` | The Direct Connect Gateways | Only gateways that a Transit Gateway is attached to show, by their id |
| `directconnect:DescribeDirectConnectGatewayAssociations` | The VPN Gateways and Transit Gateways behind each Direct Connect Gateway | Direct Connect Gateways show with no line to them |

### Without the permissions

A role without these actions is not an error. The rest of the account is
collected as usual, and the map only lacks what the role cannot read. Data that
was collected earlier is removed, so an old circuit never looks live.

One notice covers all accounts and lists the missing actions. Which one appears
depends on what the map can still see:

| Notice | Level | When |
|---|---|---|
| Dedicated connections not collected | Info | Some role lacks an action, and nothing on the map points at a Direct Connect Gateway that could not be read |
| Dedicated connection gateway not read | Warning | A Transit Gateway is attached to a Direct Connect Gateway, and no account's role may read that gateway. The map shows the gateway by its id, in a card named `Account not known` |

[Troubleshooting](../operator-manual/troubleshooting.md#the-status-window) has
the fix for both.

To keep one kind of data out, leave its action out of the policy. AWS sends the
BGP password in the answer about virtual interfaces, and the collector never
reads that field, as described in
[Security](../operator-manual/security.md#what-is-stored-and-what-is-never-stored).
If you do not want AWS to send it at all, leave out
`directconnect:DescribeVirtualInterfaces`.

### Turn it off

If you do not use Direct Connect, or do not want it on the map, turn it off. The
collector then makes none of these calls, and no notice appears.

With Helm, set this in your values file and run `helm upgrade`:

```yaml
collector:
  directConnect: false
```

With Docker Compose, add this line to the `.env` file and start the stack again
with `docker compose up -d`:

```bash
COLLECT_DIRECT_CONNECT=false
```

The next collection first removes every circuit, virtual interface, and Direct
Connect Gateway from the database, for all accounts. The map then looks as if
there were no Direct Connect. A Transit Gateway Route Table still lists a route
whose next hop is a Direct Connect Gateway, because that route is part of the
Route Table. To bring Direct Connect back, set the value to `true`. The next
collection reads it again.

[Direct Connect](../user-guide/dynamic-map.md#direct-connect) shows what you see
on the map, and its [known limits](../user-guide/dynamic-map.md#known-limits).

## Next

Install with [Helm](helm/README.md) or [Docker Compose](docker-compose.md).
