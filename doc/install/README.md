# Install

Kladograph runs on Kubernetes with Helm, or on one machine with
Docker Compose. Pick the quick start that matches you. Each one links to its
full page.

Every command installs the latest release, never a dev build. The chart and
both images share one version, and each chart runs the images of its own
release, so a release is picked with one number. To pin one, see
[Pin a release](#pin-a-release).

## Quick start

Every install collects the region `eu-central-1` until you set your own. In
Helm, add `--set 'aws.regions={eu-west-1,us-east-1}'` with your regions. In
Docker Compose, set `AWS_REGIONS=eu-west-1,us-east-1`.

### Server mode on Amazon EKS

For a shared install that collects many accounts with IAM roles.

**Before you start**, create the collector role and the read-only role in
every account, as described in
[AWS access, server mode](aws-access.md#server-mode).

```bash
helm install kladograph oci://ghcr.io/kladostack/charts/kladograph \
  --namespace kladograph --create-namespace \
  --set memgraph.deploy=true \
  --set 'accounts={111111111111,222222222222}' \
  --set serviceAccount.annotations."eks\.amazonaws\.com/role-arn"=arn:aws:iam::111111111111:role/kladograph-collector
kubectl -n kladograph port-forward svc/kladograph 8080:80
```

Open `http://localhost:8080`. The full setup, with an ingress and a login,
is on the [Helm page](helm/README.md).

### Local mode on Kubernetes on your machine

For kind, k3d, or minikube, with the AWS profiles you already use.

**Before you start**, check that your own AWS user can read the accounts, as
described in [AWS access, local mode](aws-access.md#local-mode). Then create
the cluster with your `~/.aws` mounted into its node:

```bash
k3d cluster create kladograph -v "$HOME/.aws:/host/aws@all"
helm install kladograph oci://ghcr.io/kladostack/charts/kladograph \
  --namespace kladograph --create-namespace \
  --set deployMode=local --set localAws.hostPath=/host/aws \
  --set localAws.runAsUser=$(id -u) --set localAws.runAsGroup=$(id -g) \
  --set memgraph.deploy=true --set 'accounts={111111111111,222222222222}'
kubectl -n kladograph port-forward svc/kladograph 8080:80
```

Open `http://localhost:8080`. For kind and minikube, see the
[Helm page](helm/README.md#local-mode-on-a-cluster-on-your-machine).

### Local mode with Docker Compose

For one machine, with the AWS profiles you already use.

**Before you start**, check that your own AWS user can read the accounts, as
described in [AWS access, local mode](aws-access.md#local-mode).

1. Get the Compose file:

   ```bash
   git clone https://github.com/kladostack/kladograph.git
   cd kladograph
   ```

2. Create `deploy/config/accounts.yaml` with the ids of the accounts to
   collect, one quoted id per line:

   ```yaml
   - "111111111111"
   - "222222222222"
   # add one line per account
   ```

3. Start the stack:

   ```bash
   KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d
   ```

Open `http://localhost:8080`. The full setup is on the
[Docker Compose page](docker-compose.md).

## Pin a release

Leave the version out to get the latest release. To stay on one release,
take its number from the
[releases page](https://github.com/kladostack/kladograph/releases):

| Install | How to pin |
|---|---|
| Helm | Add `--version <version>` to `helm install` and `helm upgrade`. The chart runs the images of its own release |
| Docker Compose | Set `KLADOGRAPH_VERSION=<version>`. It picks both images |

The [release notes](../releases/README.md) say what each release changed.

## Verify the images

Both images and the chart are signed by the workflow that built them. You can
check that they come from this project's repository and were not changed since.

The [GitHub CLI](https://cli.github.com) checks the build record. Log in with
`gh auth login` first.

```bash
gh attestation verify oci://ghcr.io/kladostack/kladograph-backend:<version> --owner kladostack
gh attestation verify oci://ghcr.io/kladostack/kladograph-frontend:<version> --owner kladostack
gh attestation verify oci://ghcr.io/kladostack/charts/kladograph:<version> --owner kladostack
```

[Cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3 checks
the signature and needs no account. These commands accept releases only.

```bash
for name in kladograph-backend kladograph-frontend charts/kladograph; do
  cosign verify "ghcr.io/kladostack/$name:<version>" \
    --certificate-identity-regexp '^https://github\.com/kladostack/kladograph/\.github/workflows/ci\.yaml@refs/heads/main$' \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com
done
```

## Deploy modes

The deploy mode decides where the collector gets AWS credentials.

| | `local` | `server` |
|---|---|---|
| Credentials | Your AWS config folder, `~/.aws`, mounted read only | One IAM role for the collector, which assumes a read-only role in each account |
| Sign-in | On your machine, or from the map with IAM Identity Center | None. The credentials refresh by themselves |
| Account list | Optional. Without one, the default profile's account is collected, or every account in your AWS config when there is no default profile | Required |

## What works where

| | Helm on EKS | Helm on kind, k3d, minikube | Docker Compose |
|---|---|---|---|
| `local` mode | No. Nodes have no `~/.aws` | Yes | Yes |
| `server` mode | Yes, with IRSA or EKS Pod Identity | Only if you give the pod AWS credentials yourself | Only on a host with an instance role |
| Sign-in from the map | Not used | Yes | Yes |
| Login to the map | Optional, see [Authentication](authentication.md) | Not needed | Not needed |

## Pages in this section

| Page | What it covers |
|---|---|
| [AWS access](aws-access.md) | Local mode profiles and sign-in, and the IAM roles for server mode |
| [Helm](helm/README.md) | Every Helm setting on one page, with example values files |
| [Docker Compose](docker-compose.md) | One machine |
| [Authentication](authentication.md) | A login in front of the map on a shared cluster |
