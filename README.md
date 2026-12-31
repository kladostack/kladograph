<img src="frontend/public/logo.svg" alt="The Kladograph logo, a network graph shaped like a branching tree" width="96">

# Kladograph

[Website](https://kladograph.kladostack.com) | [Documentation](doc/README.md) | [Install](doc/install/README.md) | [Releases](https://github.com/kladostack/kladograph/releases)

A live, browser-based map of your cloud network, on AWS today. A collector reads the
network resources of all your AWS accounts, writes them into a graph
database, and a web map draws it. It covers Transit Gateways and their Route
Tables, VPCs, subnets, gateways, peerings, VPN, Direct Connect, Load Balancers,
API Gateways, CloudFront, WAF, Shield, Network ACLs, and Security Groups. It only
reads from AWS.

[![The account view, with a VPC opened to show its traffic, its Direct Connect path, its Network ACL, its Security Groups, and its ingress map](doc/user-guide/images/account-view-short.webp)](doc/user-guide/account-view.md)

*The account view, with sample data. The [user guide](doc/user-guide/README.md) has videos of every view.*

- **Every account on one map**, with shared Transit Gateways linked to their
  owner, and the routes between them.
- **Drill down** from all Transit Gateways to one account's Route Tables,
  VPCs, and subnets, with egress and ingress traffic per Route Table.
- **Direct Connect.** See which circuits your gateways use, and the networks
  [behind them](doc/user-guide/dynamic-map.md#direct-connect).
- **Network ACLs and Security Groups.** Read the rules of a subnet or a VPC, and
  find the groups that are open to the internet. You
  [turn them on](doc/user-guide/security-rules.md#turn-it-on) with one setting.
- **Account tree and IPAM.** See the address space per account, the
  overlaps, and the free blocks.
- **Live.** The map updates when a collection finishes, and tells you which
  accounts it could not read and how to fix them, including signing in to
  AWS from the map.
- **Read only and safe.** The collector makes describe and list calls only.
  Keys and tokens are never stored, and the rules of Network ACLs and Security
  Groups only when you turn them on.

AWS is the only cloud collected today. The database, the API, and the map are
cloud-neutral, so a future cloud provider would only need its own collector.

## Why Kladograph

A cloud network rarely stops at one account. A request can cross a Transit
Gateway, a Route Table, a peering, and a VPC that belong to four different
teams. Most tools show one resource, one VPC, or one path at a time, so the
whole picture stays in somebody's head or in a diagram drawn by hand.

Kladograph shows every account and how they connect on one map, then opens any
of them down to its subnets. The map follows your network, because it is drawn
again after each collection.

AWS has good tools of its own, and each answers a different question.

| AWS tool | Good for | Where it stops for this job |
|---|---|---|
| [VPC resource map](https://docs.aws.amazon.com/vpc/latest/userguide/view-vpc-resource-map.html) | The subnets, Route Tables, Internet Gateways, NAT Gateways, and gateway endpoints of a VPC | You open it for one VPC at a time |
| [AWS Network Manager](https://docs.aws.amazon.com/network-manager/latest/tgwnm/nm-monitoring-console.html) | Transit Gateway networks and their on-premises sites, with events and metrics | It covers the Transit Gateways you register in a global network. [Other accounts](https://docs.aws.amazon.com/network-manager/latest/tgwnm/nm-multi-account.html) need AWS Organizations, trusted access, and a delegated administrator |
| [Reachability Analyzer](https://docs.aws.amazon.com/vpc/latest/reachability/how-reachability-analyzer-works.html) | Finding out why one path works or fails | Each analysis is one source and one destination in the same Region, and is [charged](https://aws.amazon.com/vpc/pricing/) |
| [Amazon VPC IPAM](https://docs.aws.amazon.com/vpc/latest/ipam/monitor-cidr-compliance-ipam.html) | Planning addresses and finding overlaps | It shows addresses, not connections. Several accounts or Regions need its [paid tier](https://docs.aws.amazon.com/vpc/latest/ipam/pricing-ipam.html) |
| [Workload Discovery on AWS](https://docs.aws.amazon.com/solutions/latest/workload-discovery-on-aws/solution-overview.html) | Architecture diagrams of discovered resources | AWS no longer offers it, and its [repository](https://github.com/aws-solutions/workload-discovery-on-aws) is archived |

Kladograph does not replace them. It does not test whether a packet gets
through, and it is as current as its last collection. Use it to see what
connects to what, then use Reachability Analyzer to test one path.

*Checked against the AWS documentation in December 2026. Kladograph is an
independent project. It is not affiliated with, sponsored by, or endorsed by
AWS.*

## Quick start

Select the installation mode that fits your use case. Each mode needs AWS read
access set up first, as described in [AWS access](doc/install/aws-access.md).

Each mode installs the latest release by default and collects the default
region, `eu-central-1`. You can change it to your own list of regions, as shown
in [Install](doc/install/README.md#quick-start).

**Server mode on Amazon EKS.** In this mode you install the service centrally,
and your teams share it.

The collector needs an IAM role that can read every account. If you already
have an IAM role with the right cross-account permissions, set that role in the
Helm chart. Otherwise, create the role first and give it the required read-only
permissions.

The minimum required permissions are explained in
[AWS access](doc/install/aws-access.md#server-mode).

```bash
curl -fsSLO https://raw.githubusercontent.com/kladostack/kladograph/main/doc/install/helm/examples/server-eks.yaml
# put your account ids and the collector role's ARN into server-eks.yaml
helm install kladograph oci://ghcr.io/kladostack/charts/kladograph \
  --namespace kladograph --create-namespace -f server-eks.yaml
```

**Local mode on Kubernetes on your machine.** The collector uses your own AWS
profiles.

```bash
k3d cluster create kladograph -v "$HOME/.aws:/host/aws@all"
helm install kladograph oci://ghcr.io/kladostack/charts/kladograph \
  --namespace kladograph --create-namespace \
  --set deployMode=local --set localAws.hostPath=/host/aws \
  --set localAws.runAsUser=$(id -u) --set localAws.runAsGroup=$(id -g) \
  --set memgraph.deploy=true --set 'accounts={111111111111,222222222222}'
```

**Local mode with Docker Compose.** The collector uses your own AWS profiles.

```bash
git clone https://github.com/kladostack/kladograph.git
cd kladograph
```

Create `deploy/config/accounts.yaml` with your account ids, one quoted id per
line:

```yaml
- "111111111111"
- "222222222222"
# add one line per account
```

Then start it and open `http://localhost:8080`:

```bash
KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d
```

See [Install](doc/install/README.md) for a detailed explanation of each
installation method.

## Signed images and chart

The images and the Helm chart are signed by the GitHub workflow that builds
them. To check one, use the [GitHub CLI](https://cli.github.com):

```bash
gh attestation verify oci://ghcr.io/kladostack/kladograph-backend:latest --owner kladostack
```

[Verify the images](doc/install/README.md#verify-the-images) has the commands
for the other image and the chart, and for Cosign. The
[build records](https://github.com/kladostack/kladograph/attestations) are
public too.

## Documentation

The [documentation](doc/README.md) covers installing, operating, and using the
map, and contributing to it.

## Contributing

[Contributing](CONTRIBUTING.md) explains how to propose a change. Report a
security problem privately, as described in the [Security policy](SECURITY.md).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
