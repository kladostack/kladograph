# CI and releases

One workflow, `.github/workflows/ci.yaml`, tests every change and publishes
it. One script, `scripts/version.py`, decides every version number. Nobody
edits a version field by hand.

## The short version

1. Open a pull request and give it one release label, `release:patch`,
   `release:minor`, or `release:major`. With no label it is a patch.
2. Every push to the pull request builds a dev version, such as
   `1.3.0-dev-42.118`. It is the version the merge will release, plus
   `-dev-<pull request>.<build>`.
3. Merge. CI raises the version in every version field, commits that to
   `main`, tags it `v1.3.0`, and publishes the images, the chart, and the
   GitHub release.
4. If a step fails, fix the cause and re-run the pipeline. The re-run finds
   the release it already made and does not raise the version again.

## What runs

Every trigger runs the same tests first, in parallel.

| Job | What it checks |
|---|---|
| `backend-tests` | `uv run pytest --cov`, the unit tests with coverage. It fails under the `fail_under` floor in `backend/pyproject.toml` |
| `backend-integration` | The unit and integration tests together against a fresh Memgraph container, with a coverage floor of 80% |
| `frontend-tests` | `tsc --noEmit`, `npm run test:coverage` with its floors, and `npm run build` |
| `e2e` | The end-to-end tests. Playwright drives the production build in Chromium against the API and a fresh Memgraph seeded with the fake accounts. A failure keeps the `e2e-report` artifact |
| `chart-lint` | `helm lint` in both deploy modes and with every example values file, the version script's own tests, `version.py check`, the documentation style, and the generated Helm docs |

Each test job writes its coverage table to the run summary and keeps the
report as a run artifact. [Testing](testing/README.md) explains every kind
of test and how to run each one locally.

When every test passes, three jobs publish.

1. `meta` decides the version, as described in the next section. On a
   release it also commits the bump to `main` and pushes the tag.
2. `images` builds the backend and frontend images for `linux/amd64` and
   `linux/arm64` from the commit `meta` chose, and pushes them to
   `ghcr.io/kladostack/`. The last stage of each image is never cached, so
   every build gets the newest security fixes for its system packages.
3. `chart` packages the chart with that version as both chart version and
   app version and pushes it to `oci://ghcr.io/kladostack/charts`. The chart's
   image repositories are set to the owner that pushes, so a fork publishes
   to its own owner. On a release it also creates the GitHub release, whose
   notes end with the commands that check the signatures.

The `images` and `chart` jobs also sign what they push, as described in
[Signing](#signing).

A pull request from a fork runs the tests only. So does a closed pull request,
such as one that gets a label during or after its merge. A build cache that
cannot be written does not fail an image build.

## Which version a run gets

| Trigger | Build | Version | Built from | Extra image tag |
|---|---|---|---|---|
| Pull request opened, reopened, pushed to, or its labels changed | dev | `<next>-dev-<pr>.<run>` | the pull request | `pr-<pr>` |
| Merge, which is a push to `main` | release | `<next>` | the release commit | `latest` |
| Manual run on `main` | release | the `version` input, or the last release raised by the `bump` input | the release commit | `latest` |
| Manual run on another branch | dev | `<next>-dev-<run>` | that branch | none |

- A release tags both images `latest`, which Docker Compose runs by default.
  The chart gets no `latest` tag. Helm with no `--version` picks the highest
  version that is not a prerelease, and every dev version is one, because of
  its `-dev-` suffix. A dev build is never `latest` on either side.
- `<next>` is the last release raised by the pull request's label. The last
  release is the newest `vX.Y.Z` tag, or the version in the files when that
  is newer.
- `<run>` is the workflow's run number. It goes up with every run and stays
  the same when a run is re-run, so a re-run of a pull request build keeps
  its version.
- A dev build changes no file and no tag. It only labels the images and the
  chart.

### Release labels

| Label | Raises | Example from 1.2.3 | Use it for |
|---|---|---|---|
| `release:patch`, or no label | Patch | `1.2.4` | A fix, or a documentation change |
| `release:minor` | Minor | `1.3.0` | A new feature, a new setting, or a new Helm value |
| `release:major` | Major | `2.0.0` | A removed or renamed setting or Helm value, or a changed API or graph JSON |

With more than one release label, the highest one wins. Changing the label
starts a new build with the new dev version.

## What a merge does, step by step

`meta` runs `python3 scripts/version.py release --source <merge commit>`.

1. It fetches `main` and every tag.
2. It looks for a commit with the trailer `Release-Source: <merge commit>`.
   If there is one, this merge is already released. It prints that version,
   changes nothing, and the publish jobs build that release again. This is
   what makes a re-run safe.
3. It reads the labels of every pull request merged since the last release
   tag, and computes the next version from the highest one.
4. It writes the version into every version field, listed below. When the
   release table in `doc/releases/README.md` has a row for that version
   with the date `Not released yet`, it writes today's date there.
5. It commits that as `release: v<version> [skip ci]`, with the trailer
   `Release-Source: <merge commit>`, on top of the newest `main`.
6. It creates the tag `v<version>` and pushes the commit and the tag in one
   atomic push. Either both land or neither does.
7. If `main` moved in the meantime, the push is refused. It fetches `main`
   again and retries from step 2, up to three times.

`[skip ci]` keeps the release commit from starting another pipeline.

### The version fields

These are the only places that hold the version. `version.py` writes all of
them, and `version.py check` fails when one differs.

- `version` and `appVersion` in `deploy/helm/kladograph/Chart.yaml`
- `version` in `backend/pyproject.toml` and the project's entry in
  `backend/uv.lock`
- `version` in the `FastAPI` call in `backend/api/main.py`
- `version` in `frontend/package.json`, and both version fields of
  `frontend/package-lock.json`
- the two version badges in the generated chart README

Documentation never names a release number in a command. Install commands
leave the version out, so they get the latest release. Where a page shows how
to pin one, it writes `<version>`, and `version.py check` fails on a page that
names a number. The only
exception is the release notes in `doc/releases/`.

## Re-run a failed pipeline

Fix the cause, then click **Re-run failed jobs** or **Re-run all jobs**.

| Where it failed | What a re-run does |
|---|---|
| A test, before `meta` | No release was made. The re-run releases normally |
| `meta`, before the push | Nothing was pushed. The re-run releases normally |
| `images` or `chart`, after the push | The release commit and tag exist. `meta` finds them and keeps the version. The images and the chart are built and pushed again under the same version |
| The GitHub release step | The re-run finds the release and only uploads the chart file again |

A re-run never raises the version and never makes a second release commit.

## Try it without CI

Every command reads the files and the tags. `plan` fetches the tags from
GitHub first, so its answer matches CI. Add `--no-fetch` to use the local
tags only. The other commands use the local tags, so run `git fetch --tags`
before them.

```bash
# The dev version of pull request 42, build 118, and what its merge releases
python3 scripts/version.py plan --pr 42 --build 118 --labels release:minor

# What a merge of HEAD would do: the version, every changed line, the commit and the tag
python3 scripts/version.py release --source "$(git rev-parse HEAD)" --labels release:minor --dry-run --no-fetch

# Every field equal, no release number in the docs
python3 scripts/version.py check

# The version in the files
python3 scripts/version.py current
```

`plan` and `release --dry-run` write nothing. `plan` also accepts
`--dry-run`, and ignores it. `set <version>` writes every field and
is only for testing the script on a branch you throw away.

## Make a release by hand

Run the workflow from the **Actions** tab on `main`. Leave `version` empty and
pick `bump`, or set `version` to an exact `X.Y.Z` that is not tagged yet. The
same release steps run, and the same re-run rules hold.

### The first release of a new repository

A repository with no `vX.Y.Z` tag has no last release, so CI continues from the
version in the files. A push to `main` would raise that version and release it.
To start at a number of your own:

1. Turn Actions off in the repository settings, then push `main`.
2. Set up the [release token](#release-token) if `main` is protected, and create
   the three release labels.
3. Turn Actions on. If a run starts for an earlier push, cancel it before its
   `meta` job, or it releases the next version after the one in the files.
4. Run the workflow on `main` with `version` set to the first number. It may be
   lower than the version in the files, which the release then rewrites.
5. Check the [signatures](#signing). The packages are public already, as
   described in [Registry login](#registry-login).

## Release token

The release commit and the tag are pushed to `main` with the repository
secret `RELEASE_TOKEN` when it is set, and with the workflow's own
`GITHUB_TOKEN` otherwise.

- **No branch protection on `main`.** `GITHUB_TOKEN` is enough. Nothing to
  set up.
- **`main` requires pull requests.** `GITHUB_TOKEN` is refused, and `meta`
  fails with a message that names `RELEASE_TOKEN`. Create a token that may
  push past the rule, and save it as the `RELEASE_TOKEN` secret. Use a
  fine-grained personal access token for this repository only, with
  **Contents** read and write, from a user on the bypass list of the branch
  rule. Releases fail once it expires, so renew it in time. A GitHub App's
  token does not work here, because it expires after an hour.

A push made with `GITHUB_TOKEN` starts no workflow. A push made with
`RELEASE_TOKEN` would, and `[skip ci]` in the commit message stops it.

## Signing

Everything CI pushes is signed in the same job, right after the push. That
covers releases and the dev builds of pull requests and other branches.

| What | Images | Chart |
|---|---|---|
| Build provenance, a GitHub attestation that names the repository, the workflow, and the commit | Yes | Yes |
| SBOM, the list of packages in the image, as an SPDX attestation | Yes, read from the `linux/amd64` image | No |
| Cosign signature | Yes | Yes |

- **No key to keep.** Signing is keyless. The job proves its identity to
  Sigstore with a short-lived GitHub token, which is why both jobs have
  `id-token: write` and `attestations: write`.
- **By digest.** A signature belongs to the exact content, not to a tag. Every
  tag of that content is covered, and a re-run signs its new digest.
- **Public repositories only.** Every signing step is skipped while the
  repository is private. Attestations on a private repository need GitHub
  Enterprise Cloud, and a Cosign signature writes the repository's name to
  Sigstore's public log, where it cannot be removed.

[Verify the images](../install/README.md#verify-the-images) has the commands
that check a release. A dev build is signed from its own branch or pull
request, so for one of those, end the Cosign identity with `@refs/` and the
ref it ran on instead of `@refs/heads/main$`.

## Registry login

Images and the chart are pushed with the repository secret `REGISTRY_TOKEN`
and the variable `REGISTRY_USERNAME` when they are set. The token needs the
`write:packages` scope. Without them, the workflow uses its own
`GITHUB_TOKEN` and the user who triggered it.

A package that CI creates from a public repository is public at once, so anyone
can install from it. It can never be made private again. From a private
repository it starts private.

## When a check fails

| Message | Cause | Fix |
|---|---|---|
| `... is '0.6.0', Chart.yaml version is '0.7.0'` | A version field was edited by hand | Undo the edit. CI writes the version |
| `write <version> instead of a release number` | A page names a release in a command | Write `<version>` there |
| `The push to main was refused` | `main` is protected and the token may not push | Set `RELEASE_TOKEN` as described above |
| `v1.3.0 already exists` | A manual run asked for a version that is tagged | Pick a newer version, or leave `version` empty |
| `... is not on main` | The source commit is not in `main` | Run the release from `main` |
| `Run deploy/helm/helm-docs.sh and commit the result` | A `values.yaml` comment or a Helm page template changed | Run the script and commit the generated files |

## Concurrency

A new commit on a pull request cancels that pull request's running pipeline.
Runs on `main` are never cancelled, and they run one at a time. When several
merges land while a release runs, GitHub keeps only the newest waiting run.
That run releases every change merged up to it in one version. It reads the
labels of all those merges, so the highest label wins and none is lost.

## Try a pull request build

The run summary of every build shows the exact `docker pull` and
`helm install` commands for its version. To try a pull request's build, use
those, or the `pr-<number>` image tag. With Docker Compose, set
`KLADOGRAPH_VERSION=pr-<number>`.
