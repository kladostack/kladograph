# Review what is collected

Before you trust a tool with read access to your accounts, you may want to see
exactly what it keeps. The collector can write everything it collects to plain
JSON files instead of the map. You read the files, and only then build the map
from them.

The files hold what the map stores. That is ids, names, states, addresses, and what
connects to what. They never hold credentials, keys, tokens, WAF rule contents, or
policies, because the collector filters every item before it is written. The rules
of Network ACLs and Security Groups are in the files only when
`COLLECT_SECURITY_RULES` is `true`. Direct Connect is in them unless
`COLLECT_DIRECT_CONNECT` is `false`. The
[Security](security.md#what-is-stored-and-what-is-never-stored) page lists what is
never stored.

This review runs from a checkout of the source on your own machine, with your
own AWS access. An install with Helm or Docker Compose only collects into the
map, and has no review step.

## Before you start

This review is optional. Do it only if you want to see the collected data in
detail.

Set up the checkout as in
[Local development](../developer-guide/local-development.md), up to the account
list. You need Python with `uv`, your AWS config folder, and, for the last
step, a Memgraph you can write to.

## Collect to files

1. Collect every listed account to files. This opens no database:

   ```bash
   cd backend
   uv run python -m collector --dump
   ```

   The files go to `.local/aws-resource-samples/` in the working folder. Set
   `SAMPLES_DIR` to use another folder.

2. Read the files. Any JSON viewer works, for example
   `jq . .local/aws-resource-samples/*-Vpc-*.json`. There is one file per AWS
   object, named `<account id>-<type>-<id or name>.json`. A new dump replaces
   an account's previous files.

## Build the map from the files

When you are happy with what you read, write the map from those files. This
calls no AWS:

```bash
uv run python -m collector --feed-local --reset
```

`--reset` removes objects that are no longer in the files. `--update` only
adds and updates. The command stops before writing anything when a listed
account has no files.

## What a file looks like

A VPN Connection, from the fake sample data. The tunnel's pre-shared keys and
the device configuration are not in the file, because the collector never
keeps them.

```json
{
  "VpnConnectionId": "vpn-01cdf56ed2ec6eec5",
  "State": "available",
  "CustomerGatewayId": "cgw-0d0c71a07a6138e43",
  "TransitGatewayId": "tgw-01603803a839c0cb5",
  "Tags": [{ "Key": "Name", "Value": "dc-frankfurt-vpn" }],
  "Options": {
    "StaticRoutesOnly": false,
    "TunnelOptions": [
      { "OutsideIpAddress": "198.18.152.8" },
      { "OutsideIpAddress": "198.19.195.185" }
    ]
  },
  "accountId": "999990000001",
  "region": "eu-central-1"
}
```

To check that no BGP password was kept, read the Direct Connect files. This prints
the field names of every virtual interface, without their values. `authKey` and
`customerRouterConfig` are not among them:

```bash
jq -r '[paths | map(strings) | join(".")] | unique[]' \
  .local/aws-resource-samples/*-DirectConnectVif-*.json | sort -u
```

## Show files on a machine without AWS access

Copy the files and the account list to the other machine, and run
`--feed-local` there. It needs no AWS access and no `~/.aws`.
