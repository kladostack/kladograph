# Contributing

Thanks for helping. This page is how to propose a change. How to run, test,
and release the code is in the [Developer guide](doc/developer-guide/README.md).

Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
Report a security problem privately, as described in the
[Security policy](SECURITY.md), and never in a public issue.

## Propose a change

1. Open an issue for anything larger than a fix, so the approach can be
   agreed first.
2. Branch from `main` and set up a checkout as described in
   [Local development](doc/developer-guide/local-development.md).
3. Keep one change per pull request. That is one behaviour fix, one module
   move, or one provider's schema, not several at once.
4. Run the tests for what you changed. [Testing](doc/developer-guide/testing/README.md)
   says which, and `scripts/run-tests.sh` runs them all.
5. Update the documentation in the same pull request, as described below.
   Give the pull request a release label, as described in
   [Versioning](#versioning).
6. Open the pull request. CI runs the tests, then publishes test images and a
   test chart for it. [CI and releases](doc/developer-guide/ci-and-releases.md)
   explains the builds.

Never commit real account ids, names, hostnames, credentials, or sample
files from real accounts. Use placeholders such as `111111111111` and
`example.com`.

## Contributor License Agreement

Before your first pull request is merged, you accept the
[Contributor License Agreement](CLA.md). You keep your copyright, and you
grant the rights set out in it. They let the project owner license
contributions under other terms too, including commercial ones. The open source
project itself is published under the [Apache License 2.0](LICENSE).

A bot comments on your first pull request with a link. You accept once by
signing in with GitHub, and it covers your later pull requests.

**Privacy.** The bot is [CLA Assistant](https://cla-assistant.io), a hosted
service. It records your GitHub user name and id, the version of the agreement,
and the time you accepted. The project keeps this record to show which rights
it was granted. For questions about it, write to contact@kladostack.com.

## Versioning

Every merge to `main` is a release, and CI makes it. **Do not edit a version
field, and do not write a release number in the docs.** Install commands leave
the version out, so they install the latest release. Write `<version>` only
where a page shows how to pin one.

Give your pull request one release label. It decides which number the merge
raises. The project uses [semantic versioning](https://semver.org).

| Label | Change | Example |
|---|---|---|
| `release:patch`, or no label | A fix, or a documentation change | `1.2.3` to `1.2.4` |
| `release:minor` | A new feature, a new setting, or a new Helm value | `1.2.3` to `1.3.0` |
| `release:major` | A breaking change, such as a removed or renamed setting or Helm value, or a changed API or graph JSON | `1.2.3` to `2.0.0` |

Your pull request's builds show the version its merge will release, such as
`1.3.0-dev-42.118`. To see it before you push:

```bash
python3 scripts/version.py plan --pr 42 --labels release:minor
```

A change worth a note for users, such as a new feature or something to do
before an upgrade, adds a line to the next release's page in
`doc/releases/`, and a row in that section's README with the date
`Not released yet`. The release writes the real date there. The page is also
the text of the GitHub release, where relative links break, so link to other
pages with their full `https://github.com/` address. GitHub adds the list of
merged pull requests by itself.

Every step CI takes, and what to do when a release fails, is in
[CI and releases](doc/developer-guide/ci-and-releases.md).

## Documentation

The documentation has two halves.

- **For everyone.** These pages explain how to install, run, and use the
  map, with no file paths, class names, or code. They are
  `doc/architecture.md`, `doc/install/`, `doc/operator-manual/`,
  `doc/user-guide/`, and `doc/reference/`.
- **For contributors.** `doc/developer-guide/` explains how the code is
  built, and holds the design reference the map follows.

A feature and its documentation ship in the same pull request. Once it is merged, the
docs describe it as part of the product, and no page still calls it planned or a
preview. A limit goes under the feature's known limits, and a feature that is off by
default says how to turn it on.

When behaviour changes, update the page that describes it. In particular:

| Change | Update |
|---|---|
| A new feature or a new kind of resource | The feature lists in `README.md`, `doc/architecture.md`, and `doc/user-guide/README.md`, and its own section or page in `doc/user-guide/` |
| A setting or an environment variable | `doc/operator-manual/configuration.md`, and the install page that sets it |
| A Helm value | The `# --` comment in `values.yaml`, then run `deploy/helm/helm-docs.sh` |
| The Helm page's text | `deploy/helm/docs/install-helm.md.gotmpl`, then run `deploy/helm/helm-docs.sh`. Never edit `doc/install/helm/README.md` |
| A Helm example | `doc/install/helm/examples/`, which CI lints |
| What the map shows | The view's page in `doc/user-guide/`, and its screenshot in `doc/user-guide/images/`, taken from the fake sample data |
| A node or relationship | `doc/developer-guide/schema/<provider>.md`. It is the full table of source node, relationship, and target node, sorted by source label, then relationship, then target label |
| An app-shell colour | `doc/developer-guide/colors.md` |
| A provider colour | `doc/developer-guide/colors/<provider>.md` |
| What a hover or click lights | `doc/developer-guide/lighting/<provider>.md` |
| A new part of the screen or a new term | `doc/developer-guide/glossary.md` |
| A new AWS describe or list call | `deploy/iam/read-only-role-permissions.json`, or `read-only-role-security-rules.json` for a call made only with `COLLECT_SECURITY_RULES` |
| Something users must know about a release | The release's page in `doc/releases/`, and its row in that section's README |

Provider-specific labels, calls, icons, and settings go on that provider's
page under the topic, `<topic>/<provider>.md`. The shared page only links to
it.

Every page follows these writing rules, and `scripts/check_doc_style.py`
checks them in CI.

- Do not join two sentences with a semicolon.
- Use a colon only at the end of a line that introduces a list, a table, or a
  code block.
- Do not put extra context in parentheses. Give it its own sentence.
- On pages for everyone, write AWS object names as the map shows them, in
  Title Case, such as Transit Gateways, Customer Gateways, Load Balancers,
  and Route Tables.
- Each section's index links its own pages. The top index links only the
  sections.

## Where a change starts

| Change | Code |
|---|---|
| A node label or relationship | `backend/collector/<provider>/schema.py`, then the schema page, the writer, and the API |
| A cloud resource the collector should read | `backend/collector/<provider>/` |
| The JSON or an endpoint | `backend/api/main.py` and `frontend/src/types.ts` together |
| How the map looks or what a click does | `frontend/src/`, then the colour or lighting page |
| A setting | `backend/common/config.py` and `backend/.env.example` |
| Packaging | `backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.yaml`, `deploy/helm/` |

## Adding a label

1. Add the label and its id property to that provider's `NODE_ID_KEYS`.
2. Add a `REL_*` constant in that provider's schema module when the label
   needs a new relationship. Code uses the constant, not a type string
   written at the call site.
3. Emit the node from that provider's collector with the id property set.
4. Add every new or retargeted pair to
   `doc/developer-guide/schema/<provider>.md`.
5. The next collector start creates the uniqueness constraint.
6. If the map draws it, that provider's view profile places it in a
   container. A node with no parent is dropped. On AWS, both
   `providers/aws/graphModel.ts` and `TopologyGraph` enforce that.

## Icons

Icons use glyphs from [Tabler Icons](https://tabler.io/icons), under the MIT
license. Do not add a cloud provider's icon artwork to the repository,
because it is trademarked. To add an icon, take the outline SVG from Tabler
and follow the format in `frontend/public/icons/README.md`.
