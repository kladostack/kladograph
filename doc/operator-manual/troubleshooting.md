# Troubleshooting

## The status window

The **Notices** button on the right of the toolbar counts the open notices of
each level. Errors are red, warnings are amber, and info is blue. A click
opens the status window on the most severe level with something open. Apart
from the green status label, nothing else in the toolbar reports status.

Each notice is a short title and one sentence. The window never shows the
underlying error, so read the logs for the detail. A notice clears by itself
once its cause is fixed. **Acknowledge** lowers the count in your browser
only. An acknowledged info is removed. An acknowledged error or warning stays
listed until its cause is fixed, and counts again if it comes back.

When several errors show at once, fix the first one in the list. The ones
below it are often caused by it. A failed load of the map, the filters, or
the IP pools is not listed while the API or the database is the cause.

The collector never stops on these problems. It retries every cycle, as set
by `SCAN_INTERVAL_SECONDS`, or `collector.intervalSeconds` in Helm, and each
error says how often that is. The
collector's part is also at `GET /api/collector/status`, described in
[API](../reference/api.md).

### Errors

An error means the map cannot load, or cannot stay current.

| Shown as | What it means | Likely root cause | Fix |
|---|---|---|---|
| Map service not responding | The browser cannot reach the API. The map keeps what it last loaded | The API pod or container is stopped, restarting, or not ready. A proxy, ingress, or login layer in front of it has no healthy backend | Check that the API is running and read its log. In Helm, check the API pod and the ingress. In Compose, run `docker compose ps` |
| Database unavailable | The API is running, but cannot connect to Memgraph | Memgraph is stopped or restarting. `MEMGRAPH_URI` points at the wrong host or port. The Memgraph user or password is wrong. A network policy blocks the connection | Check that Memgraph is running, then check `MEMGRAPH_URI` and the database login. See [Configuration](configuration.md) |
| Database not responding in time | Memgraph is reachable, but a read ran past `MEMGRAPH_QUERY_TIMEOUT_SECONDS` | Memgraph is short of memory or CPU. A very large graph. The timeout is set too low | Give Memgraph more memory or CPU, or raise `MEMGRAPH_QUERY_TIMEOUT_SECONDS` |
| Collector not reporting | No cycle is running, and none has finished for one scan interval plus five minutes. A running cycle never counts, however long it takes. The map shows old data | The collector is stopped, crashed, or stuck. It cannot write to the database | Check that the collector is running and read its log. See [Force a new collection](#force-a-new-collection) |
| No account collected | The last cycle opened none of the accounts in the account list | The collector's own cloud identity is missing or expired. In server mode, the service account role or pod identity is missing, or it may not assume the read-only role. In local mode, every SSO session has expired, the AWS folder is not mounted, or there is no account list and your AWS config names no account | See [AWS access](../install/aws-access.md). The accounts in the window below the alert show each account's state |
| Account list problem | The collector found no usable account list, so it collected nothing | In server mode, `ACCOUNTS_FILE` is missing or holds no ids. The file is not a YAML list. An entry is not a 12-digit account id. In Helm, the ConfigMap named in `existingAccountsConfigMap` holds a bad list | Fix the list. The collector log names the problem. The next cycle picks the list up without a restart. See [Configuration](configuration.md) |
| Collection not saved | Part of the last cycle could not be written to the database. Those accounts keep their previous data | Memgraph went down or ran out of memory during the write. A write ran past the query timeout | Fix the database first. The next cycle writes the data again |
| Collection stopped | The last cycle ended on an unexpected error. The map keeps the data of the cycle before it | A bug, or a provider answer the collector does not expect | Read the collector log for the error. The collector retries on its next cycle. If it repeats, report it with the log line |
| Map could not load | The API answered, but the network map could not be read | The API failed on the graph request. The log names the error | The map tries again every 30 seconds. If it repeats, read the API log |
| Map is not loading | The first load has had no answer for 45 seconds, and the map is still empty | The database is starting or overloaded, or the network drops the request | Wait for it to answer, because the map then appears by itself. If it stays, check that the map service and the database are running |

### Warnings

A warning means the map works, but part of it is missing. Every other account
is on the map.

| Shown as | What it means | Likely root cause | Fix |
|---|---|---|---|
| Sign-in needed | The collector is waiting for you to sign in to an SSO session. The **Notices** button pulses and the browser tab is marked | An SSO session's sign-in expired | Use the **Sign in** link in the window, check that the code matches, and approve. See [Sign-in from the map](../install/aws-access.md#sign-in-from-the-map) |
| SSO session needs a login | The accounts of one SSO session could not be read | The session's sign-in expired, and no one signed in while the collector waited | Sign in from the map on the next cycle, or run the command shown on the machine whose `~/.aws` is mounted. The command is `aws sso login --sso-session <name>` |
| Account not collected | One account could not be opened. Its state and the fix show under the note | See the states below | See the states below |
| Missing permission, or Missing permissions | The accounts were collected, but AWS refused the listed actions. What those actions read is missing or out of date, and the rest of the map is current | The read-only role was created from an older policy. Network ACLs and Security Groups are turned on, but their own policy is not attached. A service control policy or a permissions boundary blocks the action, perhaps in one region only | Update the role in each listed account with [`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json). For an action listed on [Network ACLs and Security Groups](../install/aws-access.md#network-acls-and-security-groups), attach [`read-only-role-security-rules.json`](../../deploy/iam/read-only-role-security-rules.json) too, or turn the setting off. If the role already allows the action, check the organization's policies. The collector log names the region |
| Shared Transit Gateway without its owner | An account uses a Transit Gateway shared from an account the collector cannot open. Its routes through that Transit Gateway are missing | The owner account is not in the account list, or the collector cannot open it | Give the collector access to the owner account |
| Dedicated connection gateway not read | A Transit Gateway is attached to a Direct Connect Gateway, but no account's role may read that gateway. The map knows its id only. The note lists the missing permissions | The read-only role was created from an older policy, or the permissions were left out | Update the role in each account with [`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json), first in the account that owns the Direct Connect Gateway. [AWS access](../install/aws-access.md#direct-connect) lists the actions |
| Live updates stopped | The map has lost its live connection to the API for more than 20 seconds. The map does not refresh after a collection | A proxy or ingress closes long-lived connections. The API restarted. The network dropped | The map reconnects by itself. If the alert stays, allow long-lived connections on `/api/stream` in the proxy or ingress, or reload the page |
| Filters unavailable | The saved account filters could not be loaded, so the map shows every account | The API failed on the filters request | Reload the page. If it repeats, read the API log |
| IP pools unavailable | The saved IP pools could not be loaded, so IPAM uses the private address ranges | The API failed on the IP pool request | Reload the page. If it repeats, read the API log |
| Collection request failed | The **Auto** or **Manual** switch, or **Collect now**, did not reach the collector settings | The API refused the write, or did not answer. A login in front of the map may have expired | Try again. If it repeats, check your settings access and read the API log |

The states an **Account not collected** warning can show:

| State | Cause | Fix |
|---|---|---|
| Needs a login | Expired SAML or other credentials | Refresh that profile's credentials on your machine |
| Access denied, "no access to role ... in this account" | Your SSO user has no access to the profile's role in that account | Ask for access to that role, or remove the account from the account list |
| Access denied, "with no role name set, the collector reads only account ..." | Server mode with an empty role name collects only the account of the service account's role, and this account is another one | Remove the account from the account list, or use the assume role method from [AWS access](../install/aws-access.md#server-mode) |
| Access denied | In server mode, the collector role cannot assume `NetworkMapReadOnly` in that account | Check that the role exists in that account with the trust and permissions policies from `deploy/iam/`, and that the collector role may assume it |
| No sample files | `--feed-local` found no files for the account | Run `--dump` first, or check `SAMPLES_DIR`. See [Review what is collected](review-collected-data.md) |
| Collection failed | An unexpected error | Check the collector log. The line names the error class and code |

### Info

An info is a note. Acknowledging it removes it.

| Shown as | What it means | Likely root cause | Fix |
|---|---|---|---|
| Waiting for the first collection | The collector has not finished a cycle against this database yet. | A new install, a new database, or a collector that has just started | Wait one cycle. If it stays, check that the collector is running. With a manual interval, click **Collect now** |
| Collecting every account | A cycle is filling the whole map, and the note gives how many accounts are done out of all of them. The numbers update every few seconds, and the notice cannot be acknowledged. It takes a few minutes, longer with more accounts. The map fills in account by account | The first collection into an empty database | Wait for the cycle to finish. The note goes away by itself. The green label in the toolbar shows the cycle is still running |
| Only one account collected | In local mode, no accounts are listed, so the collector took the account of one profile. Your AWS config has other accounts, or profiles that may open other accounts | `AWS_PROFILE` is set, or your default profile has credentials. The note names which. Docker Compose also takes `AWS_PROFILE` from your shell or from `.env`. Helm does not read your shell, and its setting is `aws.profile` | List the accounts to collect. Or, when `AWS_PROFILE` is the reason, clear it and start the collector again. If one account is what you want, acknowledge the note |
| Dedicated connections not collected | The collector's role may not read all of Direct Connect. The rest of the map is complete. What the role cannot read is removed from the map, so an old circuit never looks live. The note lists the missing permissions | The read-only role was created from an older policy, or the permissions were left out | If you do not use Direct Connect, set [`COLLECT_DIRECT_CONNECT`](configuration.md#collector) to `false` or acknowledge the note. Otherwise update the role in each account with [`read-only-role-permissions.json`](../../deploy/iam/read-only-role-permissions.json). [AWS access](../install/aws-access.md#direct-connect) says what each missing action leaves out |
| Accounts skipped | In local mode, accounts in the account list that no profile on this machine opens. They are listed under the note | The account list holds accounts you have no profile for | Add a profile with `sso_account_id` or `role_arn` in that account, or remove the account from the list |

## Logs

| Install | Command |
|---|---|
| Helm | `kubectl -n kladograph logs deploy/kladograph-collector` |
| Docker Compose | `docker compose logs -f collector` |

A skipped account is one line, with the state, the error class and code, and
the fix. The log never contains credentials or tokens.

## Force a new collection

The collector collects every account once when it starts, then once per
interval. The interval is `SCAN_INTERVAL_SECONDS`, or `collector.intervalSeconds`
in Helm. To collect every account now, without waiting for the next interval,
switch the toolbar's collection control to **Manual** and click
**Collect now**. An example is a new account added to the list when the
interval is a day. Switch back to **Auto** to return to the interval.

**Collect now** during a running collection asks first. The account in
progress finishes, then the collection starts again from the first account.

When settings are read only, the control is disabled. Restart the collector
instead:

| Install | Command |
|---|---|
| Helm | `kubectl -n kladograph rollout restart deploy/kladograph-collector` |
| Docker Compose | `docker compose restart collector` |

The new cycle starts as soon as the collector is up. The toolbar's green
label reads "Collecting" with the accounts done until it finishes. The map
stays usable meanwhile and updates account by account.

The switch and **Collect now** are settings writes. In server mode many people
share one map, and a new collection changes what every one of them sees while
it runs. So only a viewer who may change settings can use them, as described
in [Who can change settings](security.md#who-can-change-settings).

## Common problems

| Problem | Cause | Fix |
|---|---|---|
| The collector exits at start | In server mode, no role name. In any mode, a leftover `COLLECTOR_MODE` other than `scan` | In Helm, set `aws.roleName`. In Compose, remove `COLLECTOR_MODE` from your environment, because an install only collects. A missing account list does not stop the collector. It shows as **Account list problem** |
| Every account "Needs a login" in server mode | The pod has no IAM identity | Check the service account annotation for IRSA, or the pod identity association |
| **default credentials** shows **No credentials configured** in local mode | There is no account list, no default profile with credentials, and no profile that names its account. Or the profile in `aws.profile` does not exist | List the accounts to collect in `accounts`, or set `aws.profile` to one of your profiles |
| Every account is under **Accounts skipped** in local mode on Kubernetes, with the **No account collected** error | The node does not see your AWS folder, or the collector cannot read it | Check the cluster mount and `localAws.hostPath`, and that `localAws.runAsUser` is your user id |
| A Direct Connect circuit is missing | Its region is not collected, its account is not in the account list, or the role may not read it | Add the region to `AWS_REGIONS`, or `aws.regions` in Helm. Add the account to the list. Look for a notice about dedicated connections. See the [known limits](../user-guide/dynamic-map.md#known-limits) |
| A DX is dashed and named by its id | Only a virtual interface names the circuit. Its account is not collected, or the role may not read the circuit | Collect the account that owns the circuit, or add the [missing action](../install/aws-access.md#direct-connect) |
| The bundled Memgraph pod restarts | An old chart, with a data volume owned by root | Upgrade the chart |
| The map stays empty, while accounts show in the account tree | The browser cached an old map build | Reload the page without the cache |
| Memgraph warns about `vm.max_map_count` | The node's limit is below what Memgraph recommends | Memgraph still runs. To raise the limit on minikube, run `minikube ssh -- sudo sysctl -w vm.max_map_count=524288` |
