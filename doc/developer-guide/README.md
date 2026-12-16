# Developer guide

For anyone changing Kladograph. How to propose a change is in
[CONTRIBUTING](../../CONTRIBUTING.md). How to install and run released builds
is in the [user documentation](../README.md).

## Getting started

| Page | What it covers |
|---|---|
| [Local development](local-development.md) | Run every part from a checkout, collect, dump and feed, fake sample data |
| [Testing](testing/README.md) | Every kind of test in one place. Unit, integration, and end-to-end tests, coverage, the other checks, and how to run each locally |
| [CI and releases](ci-and-releases.md) | The pipeline, how every version is made, release labels, re-running a failed release |

## How it is built

| Page | What it covers |
|---|---|
| [Code architecture](architecture.md) | The four parts in the code, what crosses each boundary, node identity |
| [Collector](collector.md) | How a scan becomes nodes and edges. Covers sessions, owner-first runs, the collector status, sign-in, sample files, and write and prune |
| [Graph schema](schema.md) | How a node is identified and relationships are stored. The AWS pairs are in [schema/aws.md](schema/aws.md) |
| [Frontend](frontend.md) | The views, and which file draws each part |

## Design reference

The rules the map follows. A change to the map updates the matching page in
the same pull request.

| Page | What it covers |
|---|---|
| [Layout](layout.md) | Toolbar, left menu, detail window, and canvas. AWS placement is in [layout/aws.md](layout/aws.md) |
| [Colours](colors.md) | App-shell colours. The AWS palette is in [colors/aws.md](colors/aws.md) |
| [Lighting](lighting.md) | What a hover or a click lights. The AWS tables are in [lighting/aws.md](lighting/aws.md) |
| [Glossary](glossary.md) | The name of every part of the screen, the board, and the backend, as used in code and reviews. The AWS terms are in [glossary/aws.md](glossary/aws.md) |

## Reference

[API](../reference/api.md) lists the endpoints and the JSON the map receives.
