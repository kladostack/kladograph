# Kladograph documentation

A live, browser-based map of cloud network topology across all your cloud
accounts. AWS is the only cloud supported today. The map shows Transit
Gateways, VPCs, Subnets, Route Tables, gateways, VPN Connections, Load
Balancers, API Gateways, and more. It also shows what exposes or protects them.

The service only reads from AWS. It never configures or changes anything there.

New here? Start with the quick starts in [Install](install/README.md).

## Using Kladograph

| Section | What it covers |
|---|---|
| [Architecture](architecture.md) | The parts, what is collected, and how a collection runs |
| [Install](install/README.md) | Quick starts, AWS access, Helm, Docker Compose, and a login in front of the map |
| [Operator manual](operator-manual/README.md) | Settings, reviewing what is collected, troubleshooting, and security |
| [User guide](user-guide/README.md) | The map and its three layout views |
| [API reference](reference/api.md) | Endpoints and JSON |
| [Releases](releases/README.md) | Release notes, and what a version number tells you |

## Contributing

| Section | What it covers |
|---|---|
| [CONTRIBUTING](../CONTRIBUTING.md) | How to propose a change |
| [Developer guide](developer-guide/README.md) | Local development, testing, CI and releases, and how the code is built |
