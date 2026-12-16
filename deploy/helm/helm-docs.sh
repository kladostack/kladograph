#!/usr/bin/env sh
# Regenerate the chart README and doc/install/helm/README.md from values.yaml.
# Needs docker or podman (CONTAINER_TOOL to choose). CI fails when the
# committed files differ from what this writes.
set -eu
cd "$(dirname "$0")/../.."
TOOL="${CONTAINER_TOOL:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}"
IMAGE=docker.io/jnorwood/helm-docs:v1.14.2
run() { $TOOL run --rm --user "$(id -u):$(id -g)" -v "$PWD:/helm-docs:z" -w /helm-docs "$IMAGE" --chart-search-root deploy/helm "$@"; }
run --template-files README.md.gotmpl
run --template-files deploy/helm/docs/install-helm.md.gotmpl --output-file ../../../doc/install/helm/README.md
