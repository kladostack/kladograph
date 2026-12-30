# Releases

Every release has a version number, `MAJOR.MINOR.PATCH`. The images, the Helm
chart, and the git tag `v<version>` of one release share that number. The
number follows [semantic versioning](https://semver.org).

- **Patch.** Fixes only. Upgrade at any time.
- **Minor.** New features, settings, or Helm values. Existing settings keep
  working.
- **Major.** Something you use changed or was removed, such as a setting, a
  Helm value, or the API's JSON. Read the release notes before you upgrade.

Downloads and the full change list of every release are on the
[GitHub releases page](https://github.com/kladostack/kladograph/releases).

## Release notes

| Version | Date | Notes |
|---|---|---|
| 0.8.0 | Not released yet | [Fit to Screen uses the free width](0.8.0.md) |
| 0.7.0 | 2026-12-30 | [Direct Connect, as a preview](0.7.0.md) |
| 0.6.0 | 2026-12-29 | [A note when only one account is collected](0.6.0.md) |
| 0.5.0 | 2026-12-28 | [Network ACLs and Security Groups](0.5.0.md) |
| 0.1.0 | 2026-12-17 | [First public release](0.1.0.md) |

## Install a release

The install pages install the latest release. To stay on one, give its
number from this page in place of `<version>`. The install pages are in
[Install](../install/README.md).

```bash
helm install kladograph oci://ghcr.io/kladostack/charts/kladograph \
  --version <version> --namespace kladograph --create-namespace -f my-values.yaml
```

To move an install to a new release, run the same command with
`helm upgrade` and the new number. With Docker Compose, set the new number in
`KLADOGRAPH_VERSION`, then run `docker compose up -d`.
