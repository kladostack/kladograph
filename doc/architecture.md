# Architecture

Kladograph is a live, browser-based map of cloud network topology.
A collector reads the network resources of your accounts, writes them into a
graph database, and a web map draws that graph. Only AWS is supported today.

## Components

```mermaid
flowchart LR
  aws["AWS accounts"] -->|"describe / list (read only)"| collector["Collector"]
  collector -->|"writes"| mg[("Memgraph")]
  api["API"] -->|"reads"| mg
  map["Map (web UI)"] -->|"/api"| api
  browser["Browser"] --> map
```

| Component | What it does | Needs |
|---|---|---|
| Collector | Every cycle, reads each listed account, writes what it found into the graph, and records what it could not read | Read-only AWS access, the account list, the database |
| Memgraph | Holds the graph and the map's settings, such as filters, IP pools, and reservations | Storage |
| API | Serves the graph and the collector status to the map, and pushes a live update when the graph changes | The database |
| Map | The web UI in the browser | The API |

The collector and the API never call each other. They share the database. The
map never talks to AWS or the database directly. Only the collector has AWS
access.

## What is collected

In every account and region, the collector reads VPCs, Subnets, Availability
Zones, Internet Gateways and NAT Gateways, VPC peerings, Transit Gateways with
their attachments, Route Tables and peerings, VPN Gateways and VPN
Connections, Customer Gateways, Load Balancers, API Gateways, CloudFront
distributions, WAF web ACLs, Shield protections, and Direct Connect circuits,
virtual interfaces, and Gateways. Direct Connect Gateways are global, so they are
read once per account. VPC Route Tables and VPC endpoints are read to work out what
connects to what. Network ACLs and Security Groups are read only when
[turned on](install/aws-access.md#network-acls-and-security-groups). What is never stored is in
[Security](operator-manual/security.md).

## A collection cycle

1. Reads the account list.
2. Opens each account, as described in [AWS access](install/aws-access.md). An account
   that uses a Transit Gateway shared from another account is collected after
   that owner, since only the owner can read the Transit Gateway's Route
   Tables.
3. Writes each account's objects and removes the ones that are gone. Accounts
   are written one at a time, so one account's failure never touches
   another's data.
4. Records what could not be read. The map shows it under **Errors** and **Warnings** in the toolbar.
5. Waits `SCAN_INTERVAL_SECONDS`, then starts again.

A cycle never stops the collector. An account it cannot open is retried on
the next cycle.

## Deploy modes

| Mode | Credentials | Typical install |
|---|---|---|
| `local` | Your AWS config folder, read only | Docker Compose, a cluster on your machine |
| `server` | One IAM role that assumes a read-only role in every account | Amazon EKS |

See [Install](install/README.md) for which mode works with which install
method.

## Next

- [Install](install/README.md)
- [User guide](user-guide/README.md)
- [Contributing](developer-guide/README.md)
