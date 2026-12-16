# Other checks

These checks are not tests of the code. They check that the chart, the
version fields, the documentation, the images, and the workflow follow their
rules. CI runs them in the `chart-lint` job.

The quick ones run together:

```bash
scripts/run-tests.sh checks
```

## Helm chart

The chart has two optional child charts, Dex and oauth2-proxy. Fetch them once,
and again after a change to `Chart.yaml`:

```bash
helm repo add dex https://charts.dexidp.io
helm repo add oauth2-proxy https://oauth2-proxy.github.io/manifests
helm dependency build deploy/helm/kladograph
```

Then lint both deploy modes, and every example values file, as CI does:

```bash
helm lint deploy/helm/kladograph --set 'accounts={111111111111}'
helm lint deploy/helm/kladograph --set deployMode=local --set localAws.hostPath=/tmp/aws
for f in server-eks local-kind; do helm lint deploy/helm/kladograph -f doc/install/helm/examples/$f.yaml; done
```

CI also checks that the chart refuses the removed `collector.mode` setting.

To see what a values file renders, or to check it against a cluster without
installing it:

```bash
helm template t deploy/helm/kladograph -f my-values.yaml
helm template t deploy/helm/kladograph -f my-values.yaml | kubectl apply --dry-run=server -f -
```

### Generated Helm docs

The values tables in the chart README and in
[the Helm install page](../../install/helm/README.md#values) are generated from
the `# --` comments in `values.yaml`. The Helm page's text comes from
`deploy/helm/docs/install-helm.md.gotmpl`. Edit those, never
`doc/install/helm/README.md`, then regenerate:

```bash
deploy/helm/helm-docs.sh
```

It runs helm-docs in a container, with Docker or Podman. CI fails when the
generated files differ from what the script writes. With rootless Podman,
use `CONTAINER_TOOL=podman`.

## Versions

```bash
python3 scripts/version.py check
python3 -m unittest scripts/test_version.py
```

`check` fails when a version field differs from the chart's version, or when
a page names a release number instead of `<version>`. The unit tests run the
version script on a throwaway git repository, releases and re-runs included.
How versions are made is in [CI and releases](../ci-and-releases.md).

## Documentation

```bash
python3 scripts/check_doc_style.py
```

It checks the writing rules in
[CONTRIBUTING](../../../CONTRIBUTING.md#documentation) on every page, and on
the `values.yaml` comments that become the values table. Code, link targets,
and URLs are exempt.

## Production build by hand

The end-to-end tests run the production build. To look at it yourself
against your own development API on port 8000:

```bash
cd frontend
npm run build
npx vite preview --port 4173
```

Development mode mounts every component twice, which has hidden bugs that
only a production build shows. Check a map change here too, not only in
`npm run dev`.

## Images and Compose

```bash
docker compose build
KLADOGRAPH_UID=$(id -u) KLADOGRAPH_GID=$(id -g) docker compose up -d
```

With no AWS credentials the collector keeps running, and the map shows the
accounts that need a login. That is a quick check that the stack is wired.

## Workflow

```bash
docker run --rm -v "$PWD:/repo" -w /repo docker.io/rhysd/actionlint:1.7.7 .github/workflows/ci.yaml
```
